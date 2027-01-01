// One row per student: the transcript as staff last saved it.
// registration_students_id is the id of the student's row in the
// registration workspace; the two workspaces are not joined.
table transcripts {
  auth = false

  schema {
    int id
    timestamp created_at?=now {
      visibility = "private"
    }

    int registration_students_id?
    json data?
    timestamp updated_at?
    text updated_by? filters=trim
  }

  index = [
    {type: "primary", field: [{name: "id"}]}
    {
      type : "btree|unique"
      field: [{name: "registration_students_id", op: "asc"}]
    }
  ]
}

// Never edited. kind "saved" is the copy a save replaced, "printed" is what
// an official copy showed.
table transcript_log {
  auth = false

  schema {
    int id
    timestamp created_at?=now {
      visibility = "private"
    }

    int registration_students_id?
    text kind? filters=trim
    json data?
    text by_name? filters=trim
  }

  index = [
    {type: "primary", field: [{name: "id"}]}
    {
      type : "btree"
      field: [{name: "registration_students_id", op: "asc"}]
    }
  ]
}
