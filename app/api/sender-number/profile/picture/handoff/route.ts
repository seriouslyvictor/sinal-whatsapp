import { takeProfilePicture } from "@/lib/profile-picture-handoff";

/**
 * Public: Evolution Go downloads the picture being set from here during the
 * upload request. Only a live, unguessable token is served (see the module).
 */
export async function GET(request: Request) {
  const image = takeProfilePicture(new URL(request.url).searchParams.get("token"));
  if (!image) {
    return new Response(null, {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return new Response(new Blob([image.slice()], { type: "image/jpeg" }), {
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
