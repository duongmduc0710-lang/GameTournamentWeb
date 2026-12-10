import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { ServiceError } from "./tournament-service";

export function handleApiError(err: unknown) {
  if (err instanceof ServiceError) {
    return NextResponse.json(
      {
        error: err.message,
        ...(err.conflicts ? { conflicts: err.conflicts } : {}),
      },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      },
      { status: 400 },
    );
  }
  const message =
    err instanceof Error ? err.message : "Unexpected server error.";
  return NextResponse.json({ error: message }, { status: 400 });
}
