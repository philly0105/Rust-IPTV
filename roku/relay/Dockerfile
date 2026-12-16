# Jellyfin's FFmpeg supports Dolby Vision reshaping in tonemap_opencl.
# Pin the Intel compute runtime and its matching graphics compiler for Debian trixie.
FROM scratch AS packages
ADD --checksum=sha256:82bd7422530740af738891c54b548eadf9bb572ff875976eddbe231e6f02482b https://repo.jellyfin.org/files/ffmpeg/debian/8.x/8.1.3-2/amd64/jellyfin-ffmpeg8_8.1.3-2-trixie_amd64.deb /jellyfin.deb
ADD --checksum=sha256:6031a63d6e8a12ce61c14efc15f2c8e727061286e3820b8594e6d00615e04d54 https://github.com/intel/compute-runtime/releases/download/26.35.39758.10/libigdgmm12_22.10.0_amd64.deb /gmm.deb
ADD --checksum=sha256:0a6e64a663ae65a0fa02d6912ae3b6b37cf85b90c21cc423fd9fef70aaf4f628 https://github.com/intel/intel-graphics-compiler/releases/download/v2.41.5/intel-igc-core-2_2.41.5%2B22716_amd64.deb /core.deb
ADD --checksum=sha256:779e1b9e88098eb25711e9a8f67c2752665bad22f134aa40ed5649f6e1b87058 https://github.com/intel/intel-graphics-compiler/releases/download/v2.41.5/intel-igc-opencl-2_2.41.5%2B22716_amd64.deb /igc.deb
ADD --checksum=sha256:61712caaddeba3d38e4f79e2a0fb23fea25596ca2d72c3144c6eea2331ec4301 https://github.com/intel/compute-runtime/releases/download/26.35.39758.10/intel-opencl-icd_26.35.39758.10-0_amd64.deb /opencl.deb

FROM python:3.12-slim-trixie
RUN --mount=type=bind,from=packages,target=/packages \
    sed -i 's/^Components: main$/Components: main non-free/' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends /packages/*.deb intel-media-va-driver-non-free libmfx-gen1.2 \
    && rm -rf /var/lib/apt/lists/*
ENV PATH="/usr/lib/jellyfin-ffmpeg:$PATH"
WORKDIR /app
COPY relay.py catalog.py ./
RUN useradd --uid 1000 --create-home relay && mkdir /work && chown relay /work
USER relay
ENV RELAY_WORK=/work PYTHONUNBUFFERED=1
EXPOSE 8099
CMD ["python", "relay.py"]
