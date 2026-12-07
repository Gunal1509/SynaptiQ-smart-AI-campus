const url = require('url');
const app = require('../backend/server');

module.exports = (req, res) => {
  const parsed = url.parse(req.url || '/', true);
  const pathParam = parsed.query.__path;

  if (pathParam !== undefined) {
    delete parsed.query.__path;
    const targetPath = Array.isArray(pathParam) ? pathParam.join('/') : String(pathParam);
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(parsed.query)) {
      if (Array.isArray(v)) {
        v.forEach((item) => qs.append(k, String(item)));
      } else if (v !== undefined) {
        qs.append(k, String(v));
      }
    }
    const queryStr = qs.toString();
    req.url = '/' + targetPath.replace(/^\/+/, '') + (queryStr ? `?${queryStr}` : '');
  } else {
    req.url = (req.url || '/').replace(/^\/api\/node(?=\/|$)/, '') || '/';
  }

  return app(req, res);
};
