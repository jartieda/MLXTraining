# Terraform para MLXTraining (GCP)

Este directorio configura la aplicación web y una API de solo escritura para cuestionarios en
Cloud Run, además de una base Firestore.

## Requisitos

- Terraform >= 1.6
- gcloud instalado y autenticado
- Proyecto de GCP con facturación habilitada. Añade Firebase al proyecto existente desde la
  consola de Firebase antes de aplicar y activa las API necesarias si el operador no tiene
  permisos para hacerlo con Terraform.
- Si ya existe la base Firestore `(default)` o una publicación de reglas `cloud.firestore`,
  no crees otra ni sobrescribas sus reglas: revisa sus usos y gestiona su importación y reglas
  antes de aplicar. Las reglas de este directorio deniegan el acceso directo a **todos** los
  documentos de esa base y podrían afectar a otras aplicaciones.

## Variables

```bash
export TF_VAR_project_id="tu-proyecto"
export TF_VAR_region="europe-west1"
export TF_VAR_service_name="mlxtraining"
export TF_VAR_image="europe-west1-docker.pkg.dev/tu-proyecto/mlxtraining/web:latest"
export TF_VAR_questionnaire_api_image="europe-west1-docker.pkg.dev/tu-proyecto/mlxtraining/questionnaire-api:latest"
```

`questionnaire_database_location` selecciona la ubicación de Firestore y por defecto es
`europe-west1`. La ubicación de una base existente no se puede cambiar. La API utiliza su
identidad de Cloud Run y un rol IAM personalizado que solo permite crear documentos, sin leer,
modificar ni borrar. Las reglas bloquean el acceso directo de los clientes; las bibliotecas de
servidor usan IAM y no las reglas. La base tiene protección contra borrado accidental.

## Construir imágenes

Desde la raíz del repositorio:

```bash
docker build -t "$TF_VAR_image" .
docker build -f api/Dockerfile -t "$TF_VAR_questionnaire_api_image" api
docker push "$TF_VAR_image"
docker push "$TF_VAR_questionnaire_api_image"
```

## Inicializar y desplegar

```bash
cd terraform
terraform init
terraform plan
```

Revisa el plan, en particular cualquier destrucción o cambio de recursos existentes y de reglas.
Solo después de la aprobación explícita aplica el plan. El estado existente puede contener
recursos ajenos a este cambio y no debe sobrescribirse. Se necesita construir y publicar ambas
imágenes antes de desplegar.

Al añadir campos al cuestionario, despliega la imagen actualizada de la API antes de publicar
la imagen web para que la validación del servidor acepte los nuevos campos.

## Acceso

La URL se devolverá al final del apply. Los documentos se guardan en las colecciones
`quiz_submissions` y `project_submissions`; el campo `payload` contiene la respuesta en JSON
sin indexar y `submittedAt` indica cuándo la API recibió el envío. Un operador autorizado puede consultar o eliminar registros desde la consola de
Firestore; la API pública no ofrece lectura ni borrado. No hay migración automática desde
PostgreSQL ni desde el navegador.

La subida siempre requiere consentimiento explícito en la página. Los datos se conservan hasta eliminación manual, y los datos que ya estaban guardados en el navegador no se sincronizan automáticamente.

## Coste

El proyecto con facturación vinculada usa Firebase Blaze: incluye la
[cuota gratuita de Firestore](https://firebase.google.com/docs/firestore/quotas), pero el exceso
puede generar cargos. Actualmente incluye 1 GiB de almacenamiento, 50.000 lecturas, 20.000
escrituras y 20.000 borrados diarios, y 10 GiB de salida al mes; solo una base por proyecto
puede disfrutar de la cuota gratuita. Revisa los límites vigentes y el consumo de todos los
servicios del proyecto. Cloud Run y otros servicios pueden generar cargos independientes.
Las alertas de presupuesto avisan, pero no limitan los gastos. Una API pública también puede
recibir tráfico automatizado: CORS no autentica a quien envía solicitudes.
