import React from "react";

const markup = '<div class="toast" id="toast"></div>';

export default function Toast() {
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}
