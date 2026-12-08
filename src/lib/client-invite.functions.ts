import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const signupInput = z.object({
  token: z.string().regex(/^[a-f0-9]{48}$/),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72),
  fullName: z.string().trim().max(120),
});

export const createClientFromInvite = createServerFn({ method: "POST" })
  .inputValidator(signupInput)
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: valid, error: validationError } = await supabaseAdmin.rpc("invite_is_valid", { _token: data.token });
    if (validationError) return { status: "unavailable" } as const;
    if (!valid) return { status: "invalid_invite" } as const;

    // The administrator delivers the one-time invite. The auth.users trigger
    // locks it and assigns only its stored viewer memberships in this insert.
    const { error } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { full_name: data.fullName, invite_token: data.token },
    });
    if (!error) return { status: "created" } as const;
    if (error.code === "email_exists" || error.code === "user_already_exists") return { status: "email_exists" } as const;
    if (error.code === "weak_password" || error.code === "validation_failed") return { status: "invalid_credentials" } as const;

    const { data: stillValid } = await supabaseAdmin.rpc("invite_is_valid", { _token: data.token });
    return { status: stillValid === false ? "invalid_invite" : "unavailable" } as const;
  });
