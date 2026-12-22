#pragma once

#include <cstdint>
#include <string>

namespace iptvnator {

/**
 * Mimet: the graphics driver's own upscaling (RTX Video Super Resolution,
 * Intel VPE), asked for with the `mimet-upscale=nvidia|intel` session line.
 * mpv offers it as the `d3d11vpp` filter, which only takes frames decoded on
 * the GPU, so it is added per file once the decoder and the picture size are
 * known. Large pictures are left alone: they gain nothing and cost the most.
 */
constexpr const char* kUpscaleOption = "mimet-upscale";
/** Replies with this id are dropped: a refused filter leaves the picture as it was. */
constexpr uint64_t kUpscaleRequestId = UINT64_MAX;

struct UpscaleState {
    std::string mode;
    std::string hwdec;
    int64_t height = 0;
    std::string applied;

    void newFile()
    {
        hwdec.clear();
        height = 0;
        applied.clear();
    }

    /** The filter this file should have, empty for none. */
    std::string wanted() const
    {
        if ((mode != "nvidia" && mode != "intel") || hwdec != "d3d11va" ||
            height <= 0 || height > 1088) {
            return "";
        }
        return std::string("d3d11vpp=scale=") + (height <= 720 ? "3" : "2") +
            ":scaling-mode=" + mode;
    }
};

} // namespace iptvnator
