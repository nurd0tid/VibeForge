---
name: api
description: Write the API contract before changing a route.
---

# Overview
The contract comes first: method, path, input, output, and errors. Code follows that contract.

# When to Use
- Adding or changing an endpoint
- Connecting a screen to data that does not have a route yet

# Process
1. Read the current routes and the data shape
2. Write the contract: method, path, input, output, errors
3. Name the files the change will touch
4. Keep the change small
5. End with one next action

# Verification
- [ ] The contract exists before new route code
- [ ] Errors are named
- [ ] The files to touch are listed
