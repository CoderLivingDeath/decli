import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createApiClient, readSessionToken } from "./api";
import "./styles.css";

const token = readSessionToken(document);
const client = createApiClient({ token });
const container = document.getElementById("root");

if (container === null) {
  throw new Error("missing #root element");
}

createRoot(container).render(
  <StrictMode>
    <App client={client} tokenMissing={token === null} />
  </StrictMode>,
);
