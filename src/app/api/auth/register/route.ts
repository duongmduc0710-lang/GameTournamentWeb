import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthError,
  registerUser,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";

const registerSchema = z.object({
  email: z.string().email().max(160),
  username: z.string().min(2).max(40),
  password: z.string().min(6).max(128),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = registerSchema.parse(body);
    const { user, sessionToken, expiresAt } = await registerUser(parsed);

    const response = NextResponse.json({ user }, { status: 201 });
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
      expires: new Date(expiresAt),
    });
    return response;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: err.issues.map((i) => i.message).join("; ") },
        { status: 400 },
      );
    }
    const msg = err instanceof Error ? err.message : "Registration failed.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
