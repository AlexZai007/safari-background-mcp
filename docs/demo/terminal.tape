# Terminal recording for the README:  vhs docs/demo/terminal.tape   (run from the repo root, Safari open)
Output docs/media/terminal-demo.gif

Set Shell "bash"
Set FontFamily "Menlo"
Set FontSize 14
Set Width 1180
Set Height 1120
Set Padding 26
Set Margin 28
Set MarginFill "#1e1b4b"
Set WindowBar Colorful
Set BorderRadius 12
Set Theme "Catppuccin Mocha"
Set TypingSpeed 45ms

Hide
Type "export PS1='\[\e[35m\]$ \[\e[0m\]' && clear"
Enter
Sleep 500ms
Show

Type "node docs/demo/demo.mjs"
Sleep 400ms
Enter
Sleep 16s
