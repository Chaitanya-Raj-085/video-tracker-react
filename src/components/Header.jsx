import React from "react";

const markup = '<header class="topbar">\n        <div class="brand">\n          <div class="brand-mark">\n            <svg viewBox="0 0 24 24" fill="none">\n              <path d="M9 7L16 12L9 17V7Z" fill="#06231e" />\n            </svg>\n          </div>\n          <div class="brand-text">\n            <b>Video Learning Tracker</b>\n            <span\n              >Local &middot; private &middot; course files stay on your\n              computer</span\n            >\n          </div>\n        </div>\n        <div class="sync-controls" aria-label="Progress saving status">\n          <div\n            class="progress-sync-status"\n            id="progressSyncPill"\n            data-state="idle"\n            role="status"\n            aria-live="polite"\n          >\n            <span class="sync-dot" aria-hidden="true"></span>\n            <span id="progressSyncText"\n              >Select a course to see save status</span\n            >\n          </div>\n          <button\n            type="button"\n            class="btn btn-sm"\n            id="retryProgressSaveBtn"\n            hidden\n          >\n            Retry save\n          </button>\n        </div>\n      </header>';

export default function Header() {
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}
