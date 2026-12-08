# Input: paginated jobs for this run, including all attempts. A partial
# retry can inherit controlled and k6 from different attempts.
[.[].jobs[] | select(.run_attempt <= $attempt)] as $jobs
| ("controlled", "k6") as $experiment
| ($jobs | map(select(.name == "measure (\($experiment))")) | max_by(.run_attempt)) as $job
| if $job.conclusion == "success" then "\($experiment)=\($job.run_attempt)"
  else error("Missing successful measurement for \($experiment) in the effective attempt")
  end
