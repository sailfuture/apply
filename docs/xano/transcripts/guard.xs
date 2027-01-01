// Rejects any Transcripts request that does not carry the service key as a
// Bearer token. Grades are education records: only Apply's server holds the
// key, and it checks that the signed-in person is an admin before it calls.
// Only the key's SHA-256 is stored here. To rotate: make a new key, put its
// hash here, then update Apply.
function transcripts_guard {
  input {
  }

  stack {
    precondition (($env.$request_auth_token|sha256) == "KEY_SHA256") {
      error_type = "accessdenied"
      error = "Unauthorized"
    }
  }

  response = true
}
