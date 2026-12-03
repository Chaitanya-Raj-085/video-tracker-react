import React from "react";
import FolderInput from "./FolderInput.jsx";
import CourseBar from "./CourseBar.jsx";
import EmptyState from "./EmptyState.jsx";
import MainSection from "./MainSection.jsx";

export default function CourseWorkspace() {
  return (
    <>
      <FolderInput />
      <CourseBar />
      <EmptyState />
      <MainSection />
    </>
  );
}
