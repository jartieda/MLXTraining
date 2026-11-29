resource "google_cloud_run_v2_service" "app" {
  name     = var.service_name
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    scaling {
      min_instance_count = 0
      max_instance_count = var.max_instances
    }

    timeout = "300s"

    containers {
      image = var.image
      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = var.cpu_limit
          memory = var.memory_limit
        }
      }

      env {
        name  = "ENVIRONMENT"
        value = var.environment
      }

      env {
        name  = "QUESTIONNAIRE_API_URL"
        value = google_cloud_run_v2_service.questionnaire_api.uri
      }

      startup_probe {
        initial_delay_seconds = 0
        timeout_seconds       = 10
        period_seconds        = 10
        failure_threshold     = 3
        http_get {
          path = "/"
          port = 8080
        }
      }

      liveness_probe {
        initial_delay_seconds = 10
        timeout_seconds       = 10
        period_seconds        = 30
        failure_threshold     = 3
        http_get {
          path = "/"
          port = 8080
        }
      }
    }

    max_instance_request_concurrency = var.container_concurrency
  }
}

resource "google_service_account" "questionnaire_api" {
  account_id   = "mlxtraining-questionnaire-api"
  display_name = "MLXTraining questionnaire API"
}

resource "google_firestore_database" "questionnaires" {
  project                 = var.project_id
  name                    = "(default)"
  location_id             = var.questionnaire_database_location
  type                    = "FIRESTORE_NATIVE"
  delete_protection_state = "DELETE_PROTECTION_ENABLED"
  deletion_policy         = "PREVENT"
  depends_on              = [google_project_service.required]
}

resource "google_firestore_field" "questionnaire_payload" {
  for_each   = toset(["quiz_submissions", "project_submissions"])
  project    = var.project_id
  database   = google_firestore_database.questionnaires.name
  collection = each.value
  field      = "payload"

  index_config {}
}

resource "google_firebaserules_ruleset" "questionnaires" {
  project = var.project_id
  source {
    files {
      name    = "firestore.rules"
      content = file("${path.module}/firestore.rules")
    }
  }
  depends_on = [google_project_service.required]
}

resource "google_firebaserules_release" "questionnaires" {
  name         = "cloud.firestore"
  project      = var.project_id
  ruleset_name = google_firebaserules_ruleset.questionnaires.name
  depends_on   = [google_firestore_database.questionnaires]
}

resource "google_project_iam_custom_role" "questionnaire_writer" {
  project     = var.project_id
  role_id     = "questionnaireFirestoreWriter"
  title       = "Questionnaire Firestore writer"
  permissions = ["datastore.entities.create"]
}

resource "google_project_iam_member" "questionnaire_firestore_writer" {
  project = var.project_id
  role    = google_project_iam_custom_role.questionnaire_writer.name
  member  = "serviceAccount:${google_service_account.questionnaire_api.email}"
}

resource "google_cloud_run_v2_service" "questionnaire_api" {
  name     = var.questionnaire_api_service_name
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.questionnaire_api.email

    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }

    timeout = "30s"

    containers {
      image = var.questionnaire_api_image

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1000m"
          memory = "512Mi"
        }
      }

      env {
        name  = "QUESTIONNAIRE_ALLOWED_ORIGINS"
        value = join(",", var.questionnaire_allowed_origins)
      }

      startup_probe {
        initial_delay_seconds = 0
        timeout_seconds       = 5
        period_seconds        = 10
        failure_threshold     = 3

        http_get {
          path = "/healthz"
          port = 8080
        }
      }
    }

    max_instance_request_concurrency = 20
  }

  depends_on = [
    google_project_iam_member.questionnaire_firestore_writer,
    google_firebaserules_release.questionnaires,
    google_firestore_field.questionnaire_payload,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "questionnaire_api_public" {
  location = google_cloud_run_v2_service.questionnaire_api.location
  name     = google_cloud_run_v2_service.questionnaire_api.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_cloud_run_service_iam_member" "public" {
  count = var.allow_unauthenticated ? 1 : 0

  location = google_cloud_run_v2_service.app.location
  service  = google_cloud_run_v2_service.app.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

resource "google_project_service" "required" {
  for_each = toset([
    "run.googleapis.com",
    "cloudbuild.googleapis.com",
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
    "firestore.googleapis.com",
    "firebaserules.googleapis.com"
  ])

  service            = each.value
  disable_on_destroy = false
}
