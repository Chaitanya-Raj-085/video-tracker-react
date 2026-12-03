import React from "react";

const markup = '<div class="course-bar" id="courseBar"></div>';

export default function CourseBar() {
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}
