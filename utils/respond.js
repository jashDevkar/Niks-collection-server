// Every reply from this server has the same shape:
//   success → { status: 200, error: null, data: { ... } }
//   failure → { status: 4xx/5xx, error: "What went wrong, in words the user can read", data: null }
// A few failures carry details in data, e.g. { problems: { price: "…" } } for form fields.

export const ok = (res, data = null, status = 200) => res.status(status).json({ status, error: null, data });

export const fail = (res, status, error, data = null) => res.status(status).json({ status, error, data });
