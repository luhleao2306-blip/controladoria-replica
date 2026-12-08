import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { operationalSettingsSchema } from "./operational-settings";
import { operationalCompanySchema, readOperationalSettings, recordAlertResolution, writeOperationalSettings } from "./operational-settings.server";
import { assertCompanyAccess } from "./platform-access.functions";

export const getOperationalSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth]).inputValidator((input: unknown) => z.object({ company: operationalCompanySchema }).parse(input))
  .handler(async ({ context, data }) => {
    await assertCompanyAccess(context, data.company);
    return readOperationalSettings(context.userId, data.company);
  });

export const saveOperationalSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth]).inputValidator((input: unknown) => z.object({ company: operationalCompanySchema, settings: operationalSettingsSchema }).parse(input))
  .handler(async ({ context, data }) => {
    await assertCompanyAccess(context, data.company);
    await writeOperationalSettings(context.userId, data.company, data.settings);
    return { ok: true };
  });

export const resolveFinancialAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth]).inputValidator((input: unknown) => z.object({ company: operationalCompanySchema, id: z.string().min(1).max(200) }).parse(input))
  .handler(async ({ context, data }) => {
    await assertCompanyAccess(context, data.company);
    await recordAlertResolution(context.userId, data.company, data.id);
    return { ok: true };
  });
