demo
tab 3; k $D $L $L $L $L $C $D $C; sleep 8; k $D $R $R $R $D $D; shot 90-movies-scrolled 3; k MEDIA_FAST_FORWARD MEDIA_FAST_FORWARD; shot 91-movies-paged 3
k $U; shot 92-movies-up 2; k $B $R $R $R $R $R; shot 93-movies-category 5; k $D; for i in $(seq 1 14); do k $D; done; shot 94-movies-end 3
k $C; sleep 4; k $M; shot 95-title-menu 2; k $B $B
tab 8; k $D $D $D $D $D $D; shot 96-settings-parental 2; k $R $C; shot 97-pin 3; k $B; k $B $D $D; shot 98-settings-about 2; k $R $D $D $D $C; shot 99-fonts 4
