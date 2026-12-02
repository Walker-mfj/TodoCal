# TodoCal agent rules

Mandatory across the repository.

- **No counters:** Do not introduce or use counters in any implementation. This includes manually incremented or decremented state, refs, module variables, sequence numbers, reset/version counters, and counters automatically changed on each render. Do not use counters to force rendering, remounting, retries, notification delivery, or event identity. Model actual state and lifecycle explicitly, derive values from source data, and use real event identity when necessary. Redesign any proposed counter-based solution rather than introducing an exception.
