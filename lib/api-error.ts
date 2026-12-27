import { NextResponse } from "next/server";

/**
 * Logs the full error server-side and returns a static, client-safe HTTP 500
 * JSON response so internal ORM or infrastructure details are never leaked.
 */
export function internalErrorResponse(
  logPrefix: string,
  fallbackMessage: string,
  error: unknown,
): NextResponse<{ success: false; error: string }> {
  console.error(logPrefix, error);
  return NextResponse.json(
    {
      success: false,
      error: fallbackMessage,
    },
    { status: 500 },
  );
}
