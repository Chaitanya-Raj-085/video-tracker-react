import React from "react";

const markup = '<input\n        type="file"\n        id="fallbackInput"\n        webkitdirectory\n        directory\n        multiple\n        hidden\n      />';

export default function FolderInput() {
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}
