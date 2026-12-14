' The channel's entry point: shows MainScene and waits until the screen closes or the scene asks
' to exit (MainScene.exitChannel, after "Exit Tsrust IPTV?").
sub Main()
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.SetMessagePort(port)
    m.global = screen.getGlobalNode()
    scene = screen.CreateScene("MainScene")
    screen.Show()
    scene.observeField("exitChannel", port)
    while true
        msg = wait(0, port)
        t = type(msg)
        if t = "roSGScreenEvent" and msg.IsScreenClosed() then return
        if t = "roSGNodeEvent" and msg.getField() = "exitChannel" and msg.getData() = true then
            screen.Close()
            return
        end if
    end while
end sub
