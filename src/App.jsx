import { useEffect } from "react";
import Header from "./components/Header.jsx";
import CourseWorkspace from "./components/CourseWorkspace.jsx";
import PwaInstall from "./components/PwaInstall.jsx";
import Toast from "./components/Toast.jsx";
import "./styles/global.css";

export default function App() {
  useEffect(() => {
    // Load the existing DOM-driven engine only after React has mounted its UI.
    import("./legacy/initializeLegacyApp.js").catch((error) => {
      console.error("Failed to initialize Video Learning Tracker", error);
    });

    if (
      import.meta.env.PROD &&
      ["http:", "https:"].includes(window.location.protocol) &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker.register("/sw.js").catch((error) => {
        console.warn("Could not register the offline app worker", error);
      });
    }
  }, []);

  return (
    <>
      <div className="app">
        <Header />
        <CourseWorkspace />
      </div>
      <PwaInstall />
      <Toast />
    </>
  );
}
