# A safer way for sessions to ask the window

The window now gets the requests of a session to use a tool through a private socket, not a network
port. Only your own account can answer them. Before, while the window's server was stopped, a program of
another account on the same machine could answer them for you. Sessions get this when they are
started or resumed in the window again: restart the sessions that run now.
