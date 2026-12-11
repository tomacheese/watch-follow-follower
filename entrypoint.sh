#!/bin/sh

while :
do
  node dist/main.js || true

  # Wait 30 minutes
  sleep 1800
done
