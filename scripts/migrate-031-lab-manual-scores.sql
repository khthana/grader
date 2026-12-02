-- Lab Manual Scores (#162, CONTEXT.md): the points a manager gives by hand for
-- the manual part of one rubric item of one Lab Submission, and the comment to
-- the Student. Idempotent; mirrors schema.sql.

-- One row per (submission × rubric item); `bulk` = given with "ให้ manual เต็ม".
CREATE TABLE IF NOT EXISTS lab_manual_scores (
  submission_id INTEGER       NOT NULL REFERENCES lab_submissions(id) ON DELETE CASCADE,
  rubric_id     TEXT          NOT NULL,
  points        NUMERIC(6,2)  NOT NULL,
  graded_by     INTEGER       REFERENCES users(id) ON DELETE SET NULL,
  graded_at     TIMESTAMPTZ   NOT NULL,
  bulk          BOOLEAN       NOT NULL DEFAULT FALSE,
  PRIMARY KEY (submission_id, rubric_id)
);

ALTER TABLE lab_submissions ADD COLUMN IF NOT EXISTS manual_comment TEXT NOT NULL DEFAULT '';
