import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/noto-sans-ethiopic";
import "./index.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { queryClient } from "./api";
import { App } from "./App";
import { LangProvider } from "./lang";
import { Toasts } from "./ui";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}><LangProvider><Toasts><App /></Toasts></LangProvider></QueryClientProvider>,
);
