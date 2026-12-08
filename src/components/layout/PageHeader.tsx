import { GlyphText } from "@/components/fx/GlyphText";
import { useRouterState } from "@tanstack/react-router";
import { useControladoriaAppearance } from "@/context/ControladoriaAppearanceContext";
import { screenForPath } from "@/lib/controladoria-appearance";

export function PageHeader({ title, description }: { title: string; description?: string }) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const { layout } = useControladoriaAppearance();
  const screen = screenForPath(path);
  const options = screen && layout.telas?.[screen];
  const heading = (options && options.titulo) || title;
  const subtitle = options && options.descricao != null ? options.descricao : description;
  return (
    <div className="relative mb-6 overflow-hidden pb-5">
      <span
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-px"
        style={{
          background:
            "linear-gradient(90deg, transparent, color-mix(in oklab, var(--neon) 60%, transparent), transparent)",
        }}
      />
      <p className="mb-1 text-[10px] font-bold tracking-[0.2em] text-[color:var(--neon)]">
        Sistema
      </p>

      <h1 className="text-2xl font-semibold tracking-tight text-foreground neon-text sm:text-3xl">
        <GlyphText text={heading} />
      </h1>
      {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
    </div>
  );
}
