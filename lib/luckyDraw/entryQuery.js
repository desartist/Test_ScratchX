/** The entries table's filters from a request's query string (shared by the list and the CSV export). */
export function entryQuery(request) {
  const params = new URL(request.url).searchParams;
  const query = {};
  for (const key of ['q', 'storeId', 'status', 'from', 'to', 'page', 'limit']) {
    const value = params.get(key);
    if (value) query[key] = value;
  }
  return query;
}
