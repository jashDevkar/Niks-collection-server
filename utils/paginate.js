// Pagination for list endpoints: ?page=1&limit=20
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

// Reads page and limit from the query string. Missing, broken or out-of-range values
// fall back to sensible ones instead of failing the request.
export function readPage(query = {}, { defaultLimit = DEFAULT_LIMIT, maxLimit = MAX_LIMIT } = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}

// What the client needs to draw page controls.
export function pageInfo({ page, limit }, total) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return { page, limit, total, totalPages, hasNextPage: page < totalPages, hasPrevPage: page > 1 };
}
