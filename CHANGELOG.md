# Changelog

## 1.0.2

The Signing Secret field of the inFakt Trigger version 1 is required, so n8n activates such a
workflow only with the secret filled in. Without it every event was refused with 401 anyway. A new
webhook, whose secret inFakt shows only after verification, needs a new inFakt Trigger node, which
keeps the secret in a credential. The code comments are in English.

## 1.0.1

Documentation only. The README now describes installing the package from npm.

## 1.0.0

First public release on npm.

## 0.14.0

Initial source snapshot of the inFakt community package. Includes the inFakt action node,
webhook and polling triggers, and example workflows.
