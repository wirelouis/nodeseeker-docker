#!/bin/bash
set -euo pipefail

IMAGE="${IMAGE:-ghcr.io/wirelouis/nodeseeker-docker:latest}"

echo "Building $IMAGE"
docker build -t "$IMAGE" .

# Authenticate to the destination registry before running this script.
docker push "$IMAGE"
echo "Published $IMAGE"
