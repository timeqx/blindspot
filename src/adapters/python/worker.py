"""Budgeted bridge for native Python discovery, Cosmic Ray operators and pytest."""
import ast
import copy
import dis
import importlib
import json
import os
import re
import sys
from pathlib import Path


def module_name(file):
    parts = list(Path(file).with_suffix("").parts)
    if parts[0] == "src":
        parts.pop(0)
    if not all(p.isidentifier() for p in parts):
        raise ValueError("Select an importable Python module: " + file)
    return ".".join(parts)


def import_paths():
    sys.path[:0] = [str(Path.cwd()), str(Path("src").resolve())]


def observe(fn, args):
    try:
        value = fn(*args)
    except Exception as e:
        return {"threw": str(e)}
    # Only freeze outcomes that round-trip without changing their Python type/value.
    encoded = json.dumps(value, allow_nan=False)
    if json.loads(encoded) != value:
        raise ValueError("Provide explicit examples for non-JSON return values.")
    return {"returned": value}


def generate(req):
    file, rule, rows = req["file"], req.get("requirement"), req.get("examples")
    tree = ast.parse(Path(file).read_bytes(), filename=file)
    functions = {f.name: f for f in tree.body if isinstance(f, ast.FunctionDef) and not f.name.startswith("_")}
    cases, unresolved = [], []
    def add(name, args, expected):
        cases.append({"fn": name, "args": args, "expected": expected, "name": f"test_{name}_{len(cases)+1}"})

    if "examples" in req:
        basis = "examples"
        if not isinstance(rows, list) or not 1 <= len(rows) <= 64:
            raise ValueError("Supply 1–64 JSON examples.")
        for row in rows:
            if (not isinstance(row, dict) or row.get("fn") not in functions or not isinstance(row.get("args"), list)
                    or ("returns" in row) == ("throws" in row) or ("throws" in row and not isinstance(row["throws"], str))):
                raise ValueError("Each example needs fn, an args array and exactly one of returns or throws.")
            add(row["fn"], row["args"], {"returned": row["returns"]} if "returns" in row else {"threw": row["throws"]})
    elif rule:
        basis = "requirement"
        exact = re.fullmatch(r"(\w+)\((.*)\)\s*(=>|throws)\s*(.+)", rule.strip())
        boundary = re.fullmatch(r"Orders of (\d+) or (more|less) qualify for free shipping\.?", rule.strip(), re.I)
        if exact and exact[1] in functions:
            expected = json.loads(exact[4])
            if exact[3] == "throws" and not isinstance(expected, str):
                raise ValueError("Expected exception message must be a JSON string.")
            add(exact[1], json.loads("[" + exact[2] + "]"), {"returned" if exact[3] == "=>" else "threw": expected})
        elif boundary and "qualifies_for_free_shipping" in functions:
            n = int(boundary[1])
            for value in [n, n + (1 if boundary[2].lower() == "more" else -1)]:
                add("qualifies_for_free_shipping", [value], {"returned": True})
        else:
            unresolved.append("Provide a concrete function(args) => JSON requirement or an examples file.")
    else:
        basis = "characterization"
        import_paths()
        mod = importlib.import_module(module_name(file))
        if Path(mod.__file__).resolve() != Path(file).resolve():
            raise ValueError("Selected module did not resolve to the disposable source.")
        for name, f in functions.items():
            params = f.args.posonlyargs + f.args.args
            if f.args.vararg or f.args.kwarg or f.args.kwonlyargs:
                unresolved.append(name + " needs explicit examples.")
                continue
            samples = []
            for p in params:
                kind = ast.unparse(p.annotation) if p.annotation else None
                values = {"int": [0, 1, -1], "float": [0.0, 1.0], "str": ["", "example"], "bool": [False, True]}.get(kind)
                for cmp in ast.walk(f):
                    if (isinstance(cmp, ast.Compare) and isinstance(cmp.left, ast.Name) and cmp.left.id == p.arg
                            and isinstance(cmp.comparators[0], ast.Constant) and type(cmp.comparators[0].value) is int):
                        n = cmp.comparators[0].value
                        values = list(dict.fromkeys([*(values or []), n-1, n, n+1]))
                samples.append(values or [])
            if any(not v for v in samples):
                unresolved.append(name + " needs explicit examples.")
                continue
            base = [v[0] for v in samples]
            inputs = [base] + [base[:i] + [x] + base[i+1:] for i, vs in enumerate(samples) for x in vs[1:]]
            for args in inputs[:64-len(cases)]:
                add(name, args, observe(getattr(mod, name), args))
            if len(cases) == 64:
                break
    module = module_name(file)
    lines = ["import importlib", "", f"subject = importlib.import_module({module!r})", ""]
    for c in cases:
        f = functions[c["fn"]]
        pos = f.args.posonlyargs + f.args.args
        if (len(c["args"]) < len(pos)-len(f.args.defaults) or (not f.args.vararg and len(c["args"]) > len(pos))
                or any(d is None for d in f.args.kw_defaults)):
            raise ValueError("Arguments do not match the positional signature of " + c["fn"])
        call = "subject." + c["fn"] + "(" + ", ".join(map(repr, c["args"])) + ")"
        lines += ["", "def " + c["name"] + "():"]
        if "returned" in c["expected"]:
            expected = repr(c["expected"]["returned"])
            lines += ["    expected = " + expected, "    try:", "        actual = " + call,
                      "    except Exception as error:", "        assert False, f'Expected {expected!r}, raised {error!r}'",
                      "    assert type(actual) is type(expected) and actual == expected"]
        else:
            lines += ["    try:", "        " + call, "    except Exception as error:",
                      "        assert str(error) == " + repr(c["expected"]["threw"]),
                      "    else:", "        assert False, 'Expected an exception'"]
    return {"plan": {"basis": basis, "cases": cases, "open": unresolved}, "content": "\n".join(lines)+"\n"}


def operators(req):
    import parso
    from cosmic_ray.operators import comparison_operator_replacement as comparison, binary_operator_replacement as binary
    allowed = {"Lt_LtE", "LtE_Lt", "Gt_GtE", "GtE_Gt", "Eq_NotEq", "NotEq_Eq", "Add_Sub", "Sub_Add", "Mul_Div", "Div_Mul"}
    classes = [c for c in [*comparison.operators(), *binary.operators()] if c.__name__.split("_", 1)[1] in allowed]
    source = Path(req["file"]).read_bytes().decode("utf8")
    lines = source.splitlines(keepends=True)
    ops = []
    def walk(node):
        for cls in classes:
            op = cls()
            for index, (start, end) in enumerate(op.mutation_positions(node)):
                if start[0] != end[0] or not any(lo <= start[0] <= hi for lo, hi in req["ranges"]):
                    continue
                # Cosmic Ray inspects a binary token's parent before replacing it.
                clone = copy.deepcopy(node, {id(node.parent): node.parent})
                mutated = op.mutate(clone, index)
                if node.type == "comparison":
                    orig = next(i for i, child in enumerate(node.children) if child.start_pos == start)
                    replacement = mutated.children[orig].get_code().strip()
                else:
                    replacement = mutated.value
                line = lines[start[0]-1]
                def column(n):
                    return len(line[:n].encode("utf-16-le"))//2 + 1
                ops.append({"operator": cls.__name__, "replacement": replacement,
                            "start": {"line": start[0], "column": column(start[1])},
                            "end": {"line": end[0], "column": column(end[1])},
                            "original": line[start[1]:end[1]]})
        for child in getattr(node, "children", ()):
            walk(child)
    walk(parso.parse(source, error_recovery=False))
    return ops


def pytest_args():
    return ["-p", "no:cacheprovider", "--color=no", "-q", "--rootdir", str(Path.cwd())]


def preflight(req):
    import pytest
    from cosmic_ray.operators import binary_operator_replacement, comparison_operator_replacement

    class Configuration:
        @pytest.hookimpl(tryfirst=True)
        def pytest_cmdline_main(self, config):
            if config.getoption("numprocesses", None) or config.getoption("reruns", 0):
                raise pytest.UsageError("Select single-process pytest without retries.")
            if config.option.collectonly or config.option.usepdb:
                raise pytest.UsageError("Disable pytest collection-only mode and interactive debugging.")
            return pytest.ExitCode.OK

    import_paths()
    status = pytest.main(pytest_args(), plugins=[Configuration()])
    return {"exitCode": int(status)}


def suite(req):
    import pytest
    root = Path.cwd()
    import_paths()
    result = {"passed": [], "failed": [], "errors": [], "diagnostics": [], "skipped": 0, "covered": []}
    trace = req.get("trace")
    covered = set()
    active = None
    if trace:
        file = (root / trace["file"]).resolve()
        try:
            code = file.read_bytes()
            tree = ast.parse(code, filename=str(file))
            compile(tree, str(file), "exec")
        except SyntaxError as e:
            result["diagnostics"].append({"phase": "compile", "file": trace["file"], "line": e.lineno,
                                          "exception": type(e).__name__, "message": e.msg})
            return {**result, "compileError": str(e), "pass": False}
        # Find the innermost expression containing the mutated operator token.
        ln, col = trace["start"]["line"], trace["start"]["column"]-1
        line = code.decode("utf8").splitlines()[ln-1]
        byte = len(line.encode("utf-16-le")[:2*col].decode("utf-16-le").encode())
        expressions = [n for n in ast.walk(tree) if isinstance(n, (ast.Compare, ast.BinOp))
                       and (n.lineno, n.col_offset) <= (ln, byte) < (n.end_lineno, n.end_col_offset)]
        if not expressions:
            return {**result, "errors": ["Could not locate the mutated expression."], "pass": False}
        expr = min(expressions, key=lambda n: (n.end_lineno - n.lineno, n.end_col_offset - n.col_offset))
        span = (expr.lineno, expr.end_lineno, expr.col_offset, expr.end_col_offset)
        # Chained comparisons share a span but can short-circuit at different opcodes.
        ordinal = 0
        if isinstance(expr, ast.Compare):
            ordinal = sum((rhs.end_lineno, rhs.end_col_offset) <= (ln, byte) for rhs in expr.comparators)
        offsets = {}
        def target(code):
            if os.path.normcase(code.co_filename) != os.path.normcase(str(file)):
                return False
            if code not in offsets:
                positions = [i.offset for i in dis.get_instructions(code)
                             if i.opname in ("COMPARE_OP", "BINARY_OP", "IS_OP", "CONTAINS_OP")
                             and tuple(i.positions) == span]
                offsets[code] = positions[ordinal:ordinal + 1]
            return bool(offsets[code])

        def hit(code, offset):
            if active and offset in offsets[code]:
                covered.add(active)

        def local(frame, event, arg):
            if event == "opcode":
                hit(frame.f_code, frame.f_lasti)
            return local

        def tracer(frame, event, arg):
            if event != "call" or not target(frame.f_code):
                return None
            frame.f_trace_opcodes = True
            frame.f_trace_lines = False
            return local

        monitoring = getattr(sys, "monitoring", None)
        if monitoring:
            def start(code, offset):
                if target(code):
                    monitoring.set_local_events(tool, code, monitoring.events.INSTRUCTION)
            tool = next(i for i in range(6) if monitoring.get_tool(i) is None)
    class Evidence:
        def pytest_collection_finish(self, session):
            for item in session.items:
                relative = item.nodeid.partition("::")[0]
                if not item.path.resolve().is_relative_to(root) or (root / relative).resolve() != item.path.resolve():
                    raise pytest.UsageError("Select tests from the disposable project: " + item.nodeid)

        @pytest.hookimpl(hookwrapper=True)
        def pytest_runtest_protocol(self, item, nextitem):
            nonlocal active
            active = item.nodeid
            yield
            active = None

        @pytest.hookimpl(hookwrapper=True)
        def pytest_runtest_makereport(self, item, call):
            rep = (yield).get_result()
            file, _, name = item.nodeid.partition("::")
            ref = {"file": file, "name": name}
            if rep.failed:
                diagnostic = {**ref, "phase": rep.when, "message": str(rep.longrepr)}
                messages = [diagnostic["message"]]
                if call.excinfo:
                    frame = call.excinfo.traceback[-1]
                    diagnostic.update(exception=call.excinfo.typename, message=str(call.excinfo.value))
                    if Path(frame.path).resolve() == (root / file).resolve():
                        diagnostic["line"] = frame.lineno + 1
                        if rep.when == "call" and call.excinfo.type is AssertionError:
                            messages.insert(0, f"pytest assertion at {file}:{frame.lineno+1}\n{call.excinfo.value}")
                result["diagnostics"].append(diagnostic)
                if rep.when != "call":
                    result["errors"].append(str(rep.longrepr))
                else:
                    result["failed"].append({**ref, "messages": messages})
            elif rep.skipped:
                result["skipped"] += 1
            elif rep.when == "call":
                result["passed"].append(ref)

        def pytest_collectreport(self, report):
            if report.failed:
                result["errors"].append(str(report.longrepr))
                result["diagnostics"].append({"phase": "collection", "file": report.nodeid,
                                              "message": str(report.longrepr)})

    # settrace can miss the first call's opcode events on newer CPython.
    if trace and monitoring:
        monitoring.use_tool_id(tool, "blindspot")
        monitoring.register_callback(tool, monitoring.events.PY_START, start)
        monitoring.register_callback(tool, monitoring.events.INSTRUCTION, hit)
        monitoring.set_events(tool, monitoring.events.PY_START)
    elif trace:
        sys.settrace(tracer)
    try:
        args = pytest_args()
        if req.get("file"):
            args.append(req["file"] + ("::" + req["name"] if req.get("name") else ""))
        status = pytest.main(args, plugins=[Evidence()])
        if trace and not monitoring and sys.gettrace() is not tracer:
            result["errors"].append("Another tracer replaced mutation coverage instrumentation.")
    finally:
        if trace and monitoring:
            monitoring.set_events(tool, 0)
            monitoring.free_tool_id(tool)
        elif trace:
            sys.settrace(None)
    result["exitCode"] = int(status)
    result["pass"] = status == 0 and bool(result["passed"]) and not result["errors"] and not result["failed"]
    if status not in (0, 1):
        result["errors"].append(f"pytest exited with status {int(status)}")
    result["covered"] = sorted(covered)
    return result


if __name__ == "__main__":
    request = json.loads(Path(sys.argv[2]).read_text(encoding="utf8"))
    handler = {"preflight": preflight, "generate": generate, "operators": operators, "suite": suite}[sys.argv[1]]
    Path(sys.argv[3]).write_text(json.dumps(handler(request), allow_nan=False), encoding="utf8")
