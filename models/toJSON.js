// Shared JSON shape for API responses: `id` instead of `_id`, no `__v`.
export function toJSON(_doc, ret) {
  ret.id = ret._id.toString();
  delete ret._id;
  delete ret.__v;
  return ret;
}
