-- Keep the temporary socket server open until the test has observed the failed TCP probe.
\echo Waiting at the PostgreSQL verification startup gate
\! while [ ! -f /startup-gate/continue ]; do sleep 0.2; done
