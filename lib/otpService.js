import OTP from '@/models/otpModel';
import otpProvider from '@/lib/otpProvider';
import { IS_DEMO, DEMO_OTP_CODE } from '@/lib/demoMode';
import { OTP_DEAD_REASONS, VoixtError, describeVoixtError, sendWhatsAppOtp, verifyWhatsAppOtp, whatsappOtpEnabled } from '@/lib/whatsapp/voixt';

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 3;
/** A real SMS provider is set up (the console "provider" only prints the code, for local use). */
const smsConfigured = () => ['twilio', 'aws-sns'].includes(process.env.OTP_PROVIDER);
import Redis from 'ioredis';

// Initialize Redis for rate limiting
let redis;
try {
  redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379,
    retryStrategy: (times) => {
      if (times === 1) {
        console.warn('Redis unavailable — OTP rate limiting disabled.');
      }
      if (times >= 3) return null;
      return Math.min(times * 200, 1000);
    },
    enableReadyCheck: false,
    enableOfflineQueue: false,
    lazyConnect: true,
  });

  redis.on('error', () => {});
} catch (err) {
  console.warn('Redis not available, rate limiting disabled');
  redis = null;
}

class OTPService {
  /**
   * Generate and send OTP
   * Rate limited to 1 per minute per phone
   */
  async generateOTP(phone, purpose, ipAddress = null, userAgent = null) {
    // Validate phone
    if (!phone || !/^\+?[1-9]\d{1,14}$/.test(phone)) {
      throw new Error('Invalid phone number format');
    }

    // Rate limiting - Redis-based
    const rateLimitKey = `otp:sent:${phone}`;
    let lastSentTime = null;
    if (redis) {
      try {
        lastSentTime = await redis.get(rateLimitKey);
      } catch {
        // Redis unreachable — degrade gracefully, same as a missing client.
      }
    }

    if (lastSentTime) {
      const secondsRemaining = Math.ceil(60 - (Date.now() - parseInt(lastSentTime)) / 1000);
      throw new Error(
        `Rate limit exceeded. Please try again in ${secondsRemaining} seconds.`
      );
    }

    // WhatsApp first (Voixt makes and checks the code). If it fails, the old way: SMS when a real
    // provider is set up, or the console in local development.
    if (whatsappOtpEnabled()) {
      try {
        const sent = await sendWhatsAppOtp({ phone, reference: `login:${phone}`, expirySeconds: OTP_TTL_MS / 1000, maxAttempts: MAX_ATTEMPTS });
        await OTP.create({ phone, channel: 'whatsapp', providerRef: sent.otpId, purpose, expiresAt: sent.expiresAt, maxAttempts: MAX_ATTEMPTS, ipAddress, userAgent });
        await this.markSent(rateLimitKey);
        return { success: true, phone, purpose, channel: 'whatsapp', expiresIn: Math.round((sent.expiresAt.getTime() - Date.now()) / 1000) };
      } catch (error) {
        if (error instanceof VoixtError && error.rateLimited) {
          const wait = error.retryAfterSeconds || 60;
          throw new Error(`Rate limit exceeded. Please try again in ${wait} seconds.`);
        }
        console.error('[OTP] WhatsApp code failed, falling back:', error instanceof VoixtError ? describeVoixtError(error) : error.message);
        if (process.env.NODE_ENV === 'production' && !smsConfigured()) {
          throw new Error('Failed to send OTP: WhatsApp is unavailable');
        }
      }
    }

    // Generate 6-digit code
    // Demo Mode: always the same code (nothing is sent; the screens show it as a hint).
    const code = IS_DEMO ? DEMO_OTP_CODE : Math.floor(100000 + Math.random() * 900000).toString();

    // Create OTP record
    const otpDoc = await OTP.create({
      phone,
      code,
      purpose,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000), // 10 minutes
      ipAddress,
      userAgent,
    });

    // Send via provider
    try {
      await otpProvider.sendOTP(phone, code);
    } catch (err) {
      // Delete OTP if sending fails
      await otpDoc.deleteOne();
      throw new Error(`Failed to send OTP: ${err.message}`);
    }

    await this.markSent(rateLimitKey);

    return {
      success: true,
      phone,
      purpose,
      channel: 'sms',
      expiresIn: 600, // 10 minutes
    };
  }

  /** Records the send for the 1-per-minute limit (Redis, when it is there). */
  async markSent(rateLimitKey) {
    if (!redis) return;
    try {
      await redis.setex(rateLimitKey, 60, Date.now().toString());
    } catch {
      // Redis unreachable — rate limit just won't be recorded this time.
    }
  }

  /**
   * Verify OTP code
   * Max 3 attempts per OTP
   */
  async verifyOTP(phone, code) {
    // Find latest OTP for this phone
    const otpDoc = await OTP.findOne({ phone }).sort({ createdAt: -1 });

    if (!otpDoc) {
      throw new Error('No OTP found. Request a new code.');
    }

    // Check if expired
    if (otpDoc.expiresAt < new Date()) {
      throw new Error('OTP has expired. Request a new code.');
    }

    // Check if already verified
    if (otpDoc.isVerified) {
      throw new Error('OTP already used.');
    }

    // Check max attempts
    if (otpDoc.attempts >= otpDoc.maxAttempts) {
      throw new Error(
        'Maximum verification attempts exceeded. Request a new code.'
      );
    }

    // WhatsApp codes are checked by Voixt.
    if (otpDoc.channel === 'whatsapp') {
      let result;
      try {
        result = await verifyWhatsAppOtp({ otpId: otpDoc.providerRef, code: String(code) });
      } catch (error) {
        if (error instanceof VoixtError && OTP_DEAD_REASONS.includes(error.code)) result = { valid: false, reason: error.code };
        else throw new Error('Could not check the code right now. Please try again.');
      }
      if (!result.valid) {
        if (result.reason === 'MISMATCH') {
          otpDoc.attempts += 1;
          await otpDoc.save();
          const remaining = result.attemptsRemaining ?? otpDoc.maxAttempts - otpDoc.attempts;
          if (remaining <= 0) throw new Error('Maximum verification attempts exceeded. Request a new code.');
          throw new Error(`Invalid OTP code. ${remaining} attempts remaining.`);
        }
        if (result.reason === 'TOO_MANY_ATTEMPTS') throw new Error('Maximum verification attempts exceeded. Request a new code.');
        if (result.reason === 'ALREADY_USED') throw new Error('OTP already used.');
        throw new Error('OTP has expired. Request a new code.');
      }
      otpDoc.isVerified = true;
      otpDoc.verifiedAt = new Date();
      await otpDoc.save();
      return otpDoc;
    }

    // Verify code
    if (otpDoc.code !== code) {
      otpDoc.attempts += 1;
      await otpDoc.save();
      const remaining = otpDoc.maxAttempts - otpDoc.attempts;
      throw new Error(`Invalid OTP code. ${remaining} attempts remaining.`);
    }

    // Mark as verified
    otpDoc.isVerified = true;
    otpDoc.verifiedAt = new Date();
    await otpDoc.save();

    return otpDoc;
  }

  /**
   * Get OTP status (for debugging)
   */
  async getOTPStatus(phone) {
    const otpDoc = await OTP.findOne({ phone }).sort({ createdAt: -1 });

    if (!otpDoc) {
      return { status: 'none' };
    }

    return {
      status: otpDoc.isVerified ? 'verified' : otpDoc.isValid() ? 'pending' : 'expired',
      isVerified: otpDoc.isVerified,
      attempts: otpDoc.attempts,
      maxAttempts: otpDoc.maxAttempts,
      expiresIn: Math.ceil((otpDoc.expiresAt - new Date()) / 1000),
      purpose: otpDoc.purpose,
    };
  }

  /**
   * Cleanup expired OTPs manually
   */
  async cleanupExpiredOTPs() {
    try {
      const result = await OTP.deleteMany({
        expiresAt: { $lt: new Date() },
      });

      console.log(`✓ Cleaned up ${result.deletedCount} expired OTPs`);
      return result;
    } catch (err) {
      console.error('Error cleaning up OTPs:', err.message);
      throw err;
    }
  }
}

export default new OTPService();
