import React from "react";

const markup = `<section class="study-activity" id="studyActivity" hidden aria-label="Study activity">
  <div class="study-activity-toolbar">
    <button
      type="button"
      class="study-month-trigger"
      id="studyMonthTrigger"
      aria-expanded="false"
      aria-controls="studyCalendarPanel"
    >
      <span class="study-month-heading">
        <strong>Study activity</strong>
        <span id="studyMonthLabel"></span>
      </span>
      <span class="study-month-strip" id="studyMonthStrip" aria-hidden="true"></span>
      <span class="study-month-hint">Open yearly calendar <span aria-hidden="true">⌄</span></span>
    </button>
    <div class="study-today-summary" aria-label="Today's study time">
      <span>Today</span>
      <strong id="studyTodayWatched">0m</strong>
      <button
        type="button"
        class="goal-btn"
        id="dailyGoalBtn"
        title="Change daily goal"
      >
        Goal <b id="dailyGoalLabel">2h</b> ✎
      </button>
    </div>
  </div>
  <div class="study-calendar-panel" id="studyCalendarPanel" hidden>
    <div class="study-calendar-header">
      <div>
        <h2>Study calendar</h2>
        <p id="studyHistoryStatus" role="status" aria-live="polite"></p>
      </div>
      <div class="study-year-controls">
        <button type="button" class="study-nav-button" id="studyPreviousYear" aria-label="Previous year">‹</button>
        <strong id="studyYearLabel"></strong>
        <button type="button" class="study-nav-button" id="studyNextYear" aria-label="Next year">›</button>
      </div>
    </div>
    <div class="study-calendar-scroll">
      <div class="study-calendar-layout">
        <div class="study-weekday-labels" aria-hidden="true">
          <span></span><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span>
        </div>
        <div class="study-calendar-content">
          <div class="study-month-labels" id="studyMonthLabels" aria-hidden="true"></div>
          <div class="study-week-grid" id="studyWeekGrid" role="group" aria-label="Days in the selected year"></div>
        </div>
      </div>
    </div>
    <div class="study-calendar-legend" aria-label="Study time heat map intensity">
      <span>Less</span><i data-level="0"></i><i data-level="1"></i><i data-level="2"></i><i data-level="3"></i><i data-level="4"></i><span>More</span>
    </div>
    <section class="study-day-detail" aria-labelledby="studyDayHeading">
      <div class="study-day-heading">
        <div>
          <h3 id="studyDayHeading">Study time by course</h3>
          <p id="studyDayTotal"></p>
        </div>
      </div>
      <div class="study-course-bars" id="studyCourseBars"></div>
    </section>
  </div>
</section>`;

export default function StudyActivity() {
  return <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: markup }} />;
}
