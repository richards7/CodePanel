#!/usr/bin/env bash
set -euo pipefail

# Build and push the CodePanel Docker image to Docker Hub
# Usage:
#   DOCKERHUB_USERNAME=youruser DOCKERHUB_TOKEN=dckr_pat_xxx ./scripts/docker-build-push.sh [tag]

IMAGE_NAME="${IMAGE_NAME:-codepanel}"
IMAGE_TAG="${1:-${IMAGE_TAG:-latest}}"

if [ -z "${DOCKERHUB_USERNAME:-}" ]; then
  read -r -p "Docker Hub Username: " DOCKERHUB_USERNAME
fi

if [ -z "${DOCKERHUB_TOKEN:-}" ]; then
  read -r -s -p "Docker Hub Personal Access Token (PAT): " DOCKERHUB_TOKEN
  echo ""
fi

FULL_IMAGE="${DOCKERHUB_USERNAME}/${IMAGE_NAME}:${IMAGE_TAG}"

echo "==> Authenticating with Docker Hub as ${DOCKERHUB_USERNAME}..."
printf '%s' "${DOCKERHUB_TOKEN}" | docker login -u "${DOCKERHUB_USERNAME}" --password-stdin

echo "==> Building image ${FULL_IMAGE}..."
docker build -t "${FULL_IMAGE}" .

echo "==> Pushing ${FULL_IMAGE} to Docker Hub..."
docker push "${FULL_IMAGE}"

echo ""
echo "Done! Image pushed to https://hub.docker.com/r/${DOCKERHUB_USERNAME}/${IMAGE_NAME}"
echo "Run with persistent volumes and bridge network:"
echo "  DOCKERHUB_USERNAME=${DOCKERHUB_USERNAME} IMAGE_TAG=${IMAGE_TAG} docker compose up -d"
