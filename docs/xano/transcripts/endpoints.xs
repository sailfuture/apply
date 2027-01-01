// A student's saved transcript (null when there is none) and the official
// copies made of it, newest first.
query transcript verb=GET {
  api_group = "Transcripts"

  input {
    int registration_students_id
  }

  stack {
    function.run transcripts_guard as $guard
    db.query transcripts {
      where = $db.transcripts.registration_students_id == $input.registration_students_id
      return = {type: "single"}
      output = ["data", "updated_at", "updated_by"]
    } as $transcript

    db.query transcript_log {
      where = $db.transcript_log.registration_students_id == $input.registration_students_id && $db.transcript_log.kind == "printed"
      sort = {transcript_log.created_at: "desc"}
      return = {type: "list"}
      output = ["id", "created_at", "by_name"]
    } as $prints
  }

  response = {transcript: $transcript, prints: $prints}
}

// Saves the whole transcript. Refuses (saved = false, with the newer copy)
// when someone saved after seen_at. The copy being replaced goes to the log.
query transcript verb=POST {
  api_group = "Transcripts"

  input {
    int registration_students_id filters=min:1
    json data
    timestamp seen_at?
    text by_name filters=trim
  }

  stack {
    function.run transcripts_guard as $guard
    db.query transcripts {
      where = $db.transcripts.registration_students_id == $input.registration_students_id
      return = {type: "single"}
    } as $current

    var $current_at {
      value = $current|get:"updated_at":0
    }

    var $saved {
      value = false
    }

    var $row {
      value = $current
    }

    conditional {
      if ($current_at == $input.seen_at) {
        conditional {
          if ($current != null) {
            db.add transcript_log {
              data = {
                registration_students_id: $input.registration_students_id
                kind                    : "saved"
                data                    : $current.data
                by_name                 : $current.updated_by
              }
            } as $kept
          }
        }

        db.add_or_edit transcripts {
          field_name = "registration_students_id"
          field_value = $input.registration_students_id
          data = {
            registration_students_id: $input.registration_students_id
            data                    : $input.data
            updated_at              : "now"
            updated_by              : $input.by_name
          }
        } as $written

        var.update $saved {
          value = true
        }

        var.update $row {
          value = $written
        }
      }
    }
  }

  response = {
    saved     : $saved
    transcript: {
      data      : $row.data
      updated_at: $row.updated_at
      updated_by: $row.updated_by
    }
  }
}

// Logs an official copy with the grades it showed.
query transcript_print verb=POST {
  api_group = "Transcripts"

  input {
    int registration_students_id filters=min:1
    json data
    text by_name filters=trim
  }

  stack {
    function.run transcripts_guard as $guard
    db.add transcript_log {
      data = {
        registration_students_id: $input.registration_students_id
        kind                    : "printed"
        data                    : $input.data
        by_name                 : $input.by_name
      }
    } as $print
  }

  response = {
    id        : $print.id
    created_at: $print.created_at
    by_name   : $print.by_name
  }
}

// One student's Toddle scores for the active school year. Reads
// toddle_term_grades, which the nightly Toddle pull keeps current.
query transcript_this_year verb=GET {
  api_group = "Transcripts"

  input {
    text student_toddle_id filters=trim|min:1
  }

  stack {
    function.run transcripts_guard as $guard
    db.query schoolYears {
      where = $db.schoolYears.isActive == true
      return = {type: "single"}
    } as $year

    precondition ($year != null) {
      error = "No school year is marked active"
    }

    db.query toddle_term_grades {
      where = $db.toddle_term_grades.schoolyears_id == $year.id && $db.toddle_term_grades.student_toddle_id == $input.student_toddle_id
      return = {type: "list"}
      output = [
        "teacher_course_title"
        "course_name"
        "grading_period_label"
        "grading_period_type"
        "score"
      ]
    } as $grades
  }

  response = {school_year: $year.year, grades: $grades}
}
