import { createContext, useContext } from "react";
import { defaultAppearance } from "@/lib/controladoria-appearance";

const ControladoriaAppearanceContext = createContext(defaultAppearance);

export const ControladoriaAppearanceProvider = ControladoriaAppearanceContext.Provider;
export const useControladoriaAppearance = () => useContext(ControladoriaAppearanceContext);
