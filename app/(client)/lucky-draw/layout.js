import React from "react";
import { Poppins } from "next/font/google";

// The customer Lucky Draw pages use Poppins, as in the Figma (Customer_LD02). next/font serves it
// from this app, so it loads even where a remote CSS @import would not.
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", variable: "--font-poppins" });

export default function CustomerLuckyDrawLayout({ children }) {
  return <div className={poppins.variable}>{children}</div>;
}
