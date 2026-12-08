output "questionnaire_api_url" {
  description = "URL del servicio web; la API de cuestionarios está disponible bajo /api."
  value       = google_cloud_run_v2_service.app.uri
}

output "questionnaire_database_name" {
  description = "Nombre de la base Firestore de cuestionarios."
  value       = google_firestore_database.questionnaires.name
}
