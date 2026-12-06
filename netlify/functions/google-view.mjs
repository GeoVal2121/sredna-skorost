// Browser key: restrict to the site origins and Maps JavaScript API in Google Cloud.
export default function googleView() {
  const key = process.env.GOOGLE_MAPS_JS_KEY;
  if (!key) return new Response("Google Maps is not configured", {status:503});
  const url = new URL("https://maps.googleapis.com/maps/api/js");
  url.search = new URLSearchParams({key, loading:"async", callback:"ssGoogleReady", v:"quarterly"}).toString();
  return Response.redirect(url,302);
}
