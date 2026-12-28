// The Commands tab. Only the state of the gate so far; the list and the page of a command, made from
// OSC_COMMANDS (commands.json), go into #commands-body.
let shownCommand = null;               // the address in the URL (#commands/run -> /run), or null

function renderCommands() {
  renderGate(document.getElementById('commands-gate'), document.getElementById('commands-body'));
}

// Called by showRoute(). An address that is not in the list is treated as none.
function showCommand(address) {
  shownCommand = OSC_COMMANDS.commands.some(c => c.address === address) ? address : null;
}
