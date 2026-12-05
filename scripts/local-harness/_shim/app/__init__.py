"""Import shim for the backend package.

`backend/app` has no `__init__.py`, so it is a namespace package. If any installed
distribution also ships a top-level `app` package, the regular package wins no matter
what the sys.path order is, and `from app.core.db import Base` fails. Pointing
`__path__` at the backend directory pins the name to this repository's code.
"""
import os

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
__path__ = [os.path.normpath(os.path.join(HERE, '..', '..', '..', 'backend', 'app'))]
