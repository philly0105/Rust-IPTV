launch; sleep 5; k $R $R $C; sleep 12
launch --ez streamingDemo true; sleep 20
# favourites and a resume point, so Home has its first rows
tab 1; k $D $D; shot 30-live-preview 3; k $C; shot 31-live-playing 14; k MEDIA_PLAY_PAUSE; shot 32-player-banner 8; k $L; shot 33-player-channels 4; k $B; k $R; shot 34-player-guide 4; k $B; k $M; shot 35-player-menu 4; k $B; sleep 1; k $B; sleep 3
k $M; shot 36-live-menu 2; k $B
tab 3; k $D; k $L $L $L $L; shot 37-movies-source 2; k $C; shot 38-source-picker 2; k $D $C; shot 39-movies-posters 8
k $D $R $R $R; shot 40-movies-focus 3; k $D $D; shot 41-movies-scrolled 3; k $C; shot 42-movie-art 6
k $C; shot 43-vod-player 20; k $D; shot 44-vod-bar 2; k $D; shot 45-vod-buttons 2; k $B $B $B; sleep 2; shot 46-movie-resume 3; k $B
tab 4; k $D $D $R $C; shot 47-show-art 6; k $D $D; shot 48-show-episodes 3; k $B
launch; shot 49-home-upnext 8; k $D $D; shot 50-home-upnext-focus 3
tab 6; shot 51-library 3; k $D $R $R; shot 52-library-resume 3
tab 7; k $D; k $R $R $R $R $C; k $L $L $L $L $D $D $D $C; shot 53-search 6; k $R $R $R $R $R $R $R; shot 54-search-results 3
tab 8; k $D $D $R; shot 55-settings-sources 3; k $C; shot 56-sources 3; k $R; shot 57-sources-panel 2; k $B; k $D $D; k $R; shot 58-sources-add 2; k $C; shot 59-phone 5; k $B; k $D $C; shot 60-editor 3; k $C; shot 61-editor-form 3; k $D $C; shot 62-keyboard 3
