import { z } from "zod";

export const palettes = ["original", "azul", "esmeralda", "violeta"] as const;
export const widths = ["padrao", "compacta", "ampla"] as const;
export const filterPositions = ["esquerda", "direita"] as const;
export const screenIds = ["painel", "dashboard", "dre", "dre-simulacao", "previsto-realizado", "fluxo-caixa", "receitas", "despesas", "lancamentos", "alertas", "configuracoes"] as const;
export const overviewPanels = ["saldo", "leitura-rapida", "indicadores", "detalhamento", "analises"] as const;
export type ScreenId = (typeof screenIds)[number];
export type OverviewPanel = (typeof overviewPanels)[number];

export const screenPaths = {
  painel: "/", dashboard: "/dashboard", dre: "/dre", "dre-simulacao": "/dre-simulacao",
  "previsto-realizado": "/previsto-realizado", "fluxo-caixa": "/fluxo-caixa", receitas: "/receitas",
  despesas: "/despesas", lancamentos: "/lancamentos", alertas: "/alertas", configuracoes: "/configuracoes",
} as const satisfies Record<ScreenId, string>;

export function screenForPath(path: string) {
  return screenIds.find(screen => screenPaths[screen] === path);
}

const screenOptions = z.object({
  titulo: z.string().trim().min(1).max(60).nullable().optional(),
  descricao: z.string().trim().max(150).nullable().optional(),
  rotulo_menu: z.string().trim().min(1).max(32).nullable().optional(),
  largura: z.enum(widths).nullable().optional(),
}).strict();
const screenSettings = z.record(z.enum(screenIds), screenOptions.nullable());
const unique = (values: string[]) => new Set(values).size === values.length;

export const layoutSchema = z.object({
  largura: z.enum(widths).optional(),
  filtros: z.enum(filterPositions).optional(),
  ordem_menu: z.array(z.enum(screenIds)).max(screenIds.length).refine(unique).optional(),
  telas_ocultas: z.array(z.enum(screenIds)).max(screenIds.length).refine(unique)
    .refine(ids => !ids.includes("painel") && !ids.includes("configuracoes")).optional(),
  blocos_painel: z.array(z.enum(overviewPanels)).min(1).max(overviewPanels.length).refine(unique).optional(),
  telas: screenSettings.optional(),
}).strict();
export type ControladoriaLayout = z.infer<typeof layoutSchema>;

export function mergeLayout(previous: ControladoriaLayout, patch: ControladoriaLayout | null) {
  if (patch === null) return {};
  const next = { ...previous, ...patch };
  if (patch.telas) {
    next.telas = { ...previous.telas };
    for (const screen of screenIds) {
      const options = patch.telas[screen];
      if (options === null) delete next.telas[screen];
      else if (options) next.telas[screen] = { ...next.telas[screen], ...options };
    }
  }
  return next;
}

export const appearanceSchema = z.object({
  title: z.string().trim().min(1).max(48),
  palette: z.enum(palettes),
  layout: layoutSchema.default({}),
});
export type ControladoriaAppearance = z.infer<typeof appearanceSchema>;
export const defaultAppearance: ControladoriaAppearance = { title: "Controladoria", palette: "original", layout: {} };
