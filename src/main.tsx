import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LoadFailure } from "./components/LoadFailure";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary
      fallback={
        <div className="h-full flex items-center justify-center bg-surface p-6">
          <LoadFailure title="SunnyD stopped working" message="Something went wrong on this page. Reload to carry on where you were." />
        </div>
      }
    >
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
