/**
 * Logs method, path, status and duration. The query string and body are
 * deliberately omitted so user query text is never written to logs (FR12).
 * A request whose connection closed before the reply was sent is logged too.
 */
export function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  const path = req.originalUrl.split('?')[0];
  const elapsed = () => (Number(process.hrtime.bigint() - start) / 1e6).toFixed(1);
  res.on('finish', () => {
    console.log(`${req.method} ${path} ${res.statusCode} ${elapsed()}ms`);
  });
  res.on('close', () => {
    if (!res.writableFinished) {
      console.log(
        `${req.method} ${path} closed by the client after ${elapsed()}ms, before the reply was sent`,
      );
    }
  });
  next();
}
