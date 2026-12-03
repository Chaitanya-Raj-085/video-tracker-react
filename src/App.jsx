import { useEffect } from "react";
import Header from "./components/Header.jsx";
import CourseWorkspace from "./components/CourseWorkspace.jsx";
import Toast from "./components/Toast.jsx";
import "./styles/global.css";

export default function App() {
  useEffect(() => {
    // Load the existing DOM-driven engine only after React has mounted its UI.
    import("./legacy/initializeLegacyApp.js").catch((error) => {
      console.error("Failed to initialize Video Learning Tracker", error);
    });
  }, []);

  return (
    <>
      <div className="app">
        <Header />
        <CourseWorkspace />
      </div>
      <Toast />
    </>
  );
}
