import React from "react";

const markup = '<p class="placeholder" id="placeholder">\n        Select a course folder to see videos and reading materials.\n      </p>';

export default function EmptyState() {
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}
