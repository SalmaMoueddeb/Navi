"""
Agent 4's evidence parsers.

WHY THIS FILE EXISTS. `backends/parsers/` is also called `parsers` and has its own
`__init__.py`. A regular package beats a namespace package during import
resolution regardless of `sys.path` order, so without this file `import
parsers.communication` finds `backends/parsers/` and fails — even with `Agent4/`
first on the path. Making this a regular package too lets path order decide, which
is what `agent4_runtime` arranges.

Each parser turns one evidence source into `NormalizedSignal` objects and nothing
else: no I/O, no merging, no persistence.
"""
