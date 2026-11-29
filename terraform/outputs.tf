output "questionnaire_api_url" {
  description = "URL pública de la API de cuestionarios."
  value       = google_cloud_run_v2_service.questionnaire_api.uri
}

output "questionnaire_database_name" {
  description = "Nombre de la base Firestore de cuestionarios."
  value       = google_firestore_database.questionnaires.name
}
