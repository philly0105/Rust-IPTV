' Qr.brs (prefix qr_, owner: sources): a QR code encoder for the "Add from phone" address
' (byte mode, error correction M, versions 1-10 are plenty for "http://192.168.1.60:8888/").
'
' STUB from the foundation commit: the signature below is final; it encodes nothing until the
' sources work lands.
'
'   qr_encode(text) -> { size, rows } or invalid when the text is too long
'       rows: array of `size` strings of "1" (dark) and "0" (light), quiet zone not included

function qr_encode(text as string) as dynamic
    return invalid
end function
