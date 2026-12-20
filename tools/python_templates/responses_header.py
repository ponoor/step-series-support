"""Messages received from the device."""

import ast
import re
from dataclasses import dataclass as _dataclass
from dataclasses import field, fields
from typing import Any, Callable, Dict, Tuple, TypeVar, Union

# Pylance custom dataclass work around
_T = TypeVar("_T")


def __dataclass_transform__(
    *,
    eq_default: bool = True,
    order_default: bool = False,
    kw_only_default: bool = False,
    field_descriptors: Tuple[Union[type, Callable[..., Any]], ...] = (()),
) -> Callable[[_T], _T]:
    return lambda a: a


def _eval_arg(value: Any) -> Any:
    """Convert a string argument the way the responses always have.

    ``"1"`` becomes ``1``, ``"1.5"`` becomes ``1.5`` and ``"true"`` becomes ``True``. Other strings
    and values that are not strings (OSC integers, floats and ``T`` / ``F``) are kept as they are.
    """
    try:
        return ast.literal_eval(value.capitalize())
    except (AttributeError, ValueError, SyntaxError, NameError):
        # Catch errors for non-strings, bad strings (i.e. ture instead of true)
        # or non-evalable strings (i.e. class name)
        return value


# Implement a custom dataclass to parse raw strings
@__dataclass_transform__(field_descriptors=(field,))
def dataclass(*args: Tuple[Any], **kwargs: Dict[str, Any]):
    def wrapper(cls):
        cls = _dataclass(cls, **kwargs)
        original_init = cls.__init__

        def __init__(self, *args, **kwargs):
            # Arguments after the last field (sent by a newer firmware)
            extra = []

            # Concat split string args
            if all([isinstance(x, str) for x in args]):
                args = (" ".join(args),)

            # Break down the args
            if len(args) == 1 and isinstance(args[0], str):
                # First look for custom regex strings
                # These will be <field_name>_re
                all_fields = fields(self)
                for i, field_name in enumerate(f.name for f in all_fields):
                    if field_name.endswith("_re"):
                        match: re.Match = getattr(self, field_name).search(args[0])
                        kwargs[field_name[:-3]] = match[0]
                        args = (
                            (args[0][: match.start()] + args[0][match.end() :]).strip(),
                        )
                args = args[0].split()

                # Now add all to kwargs
                field_names = [
                    f.name
                    for f in all_fields
                    if f.name not in kwargs and not f.name.endswith("_re")
                ]

                if len(args) > len(field_names):
                    last = [f for f in all_fields if f.name == field_names[-1]][0]
                    if last.type in (str, "str"):
                        # A string in the last field may contain spaces
                        keep = len(field_names) - 1
                        args = args[:keep] + [" ".join(args[keep:])]
                    else:
                        extra = args[len(field_names) :]
                        args = args[: len(field_names)]
                for i, arg in enumerate(args):
                    field_name = field_names[i]
                    kwargs[field_name] = arg
                args = tuple()
                kwargs.pop("address", None)

            # Remove unnecessary address identifier
            args = list(args)
            if args and args[0] == self.address:
                args.pop(0)

            # Positional args after the last field
            n_init = len([f for f in fields(self) if f.init])
            if len(args) > n_init:
                extra = args[n_init:]
                args = args[:n_init]

            # Eval positional args
            args = [_eval_arg(arg) for arg in args]

            # Eval named args
            for k, v in kwargs.items():
                kwargs[k] = _eval_arg(v)

            # Now call the generated dataclass init
            original_init(self, *args, **kwargs)
            if extra:
                self.extra_args = tuple(_eval_arg(arg) for arg in extra)

        cls.__init__ = __init__
        return cls

    return wrapper(args[0]) if args else wrapper


@dataclass
class OSCResponse(object):
    """An abstract class meant to be implemented by OSC resp objects.

    A response is made from the arguments of the OSC message as they were received: the
    arguments fill the fields in order. A string argument with spaces stays in its field
    (``/configName``, ``/error/saveConfig``). A newer firmware may add arguments after the
    last field; they are kept in :py:attr:`extra_args` and the fields are the same as without
    them. A field with a default (``Booted.resetCause``) keeps it when the firmware sends fewer
    arguments; when a field without a default is missing, the device reports a
    :py:class:`stepseries.exceptions.ParseError`.

    A response can also be made from a string, ``Busy("/busy 1 0")``. A string cannot tell
    the arguments apart from the spaces inside a string argument, so there the words after
    the last field are joined to it when it is a string (``SaveConfig``, ``ConfigName``) and
    go to :py:attr:`extra_args` otherwise.
    """

    address: str

    extra_args = ()
    """The arguments after the last field, in a tuple (``()`` when there are none).

    A newer firmware may add arguments to a message; this version of the library does not
    know their names.
    """

    @classmethod
    def _from_osc_args(cls, osc_args: Tuple[Any, ...]) -> "OSCResponse":
        """Make the response from the arguments of a received OSC message."""
        all_fields = fields(cls)
        if any(f.name.endswith("_re") for f in all_fields):
            # The firmware sends these fields in one string argument (/version):
            # parse it as a string
            resp = cls(" ".join([cls.address] + [str(x) for x in osc_args[:1]]))
            extra = osc_args[1:]
        else:
            names = [f.name for f in all_fields if f.init and f.name != "address"]
            resp = cls(**dict(zip(names, osc_args)))
            extra = osc_args[len(names) :]
        if extra:
            resp.extra_args = tuple(_eval_arg(arg) for arg in extra)
        if isinstance(resp, BaseException):
            # The message of the exception (str(), pickle): the message as a string,
            # as when the response was made from a string
            resp.args = (cls.address + " " + " ".join(str(x) for x in osc_args),)
        return resp
