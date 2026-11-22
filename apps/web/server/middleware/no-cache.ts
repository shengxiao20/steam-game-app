export default defineEventHandler((event) => {
  // Rendered pages can contain account data. Do not share-cache these responses.
  setResponseHeader(event, 'Cache-Control', 'no-store');
});
