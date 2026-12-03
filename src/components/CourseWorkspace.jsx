import React from "react";
import FolderInput from "./FolderInput.jsx";
import CourseBar from "./CourseBar.jsx";
import StudyActivity from "./StudyActivity.jsx";
import EmptyState from "./EmptyState.jsx";
import MainSection from "./MainSection.jsx";

export default function CourseWorkspace() {
  return (
    <>
      <FolderInput />
      <CourseBar />
      <StudyActivity />
      <EmptyState />
      <MainSection />
    </>
  );
}
