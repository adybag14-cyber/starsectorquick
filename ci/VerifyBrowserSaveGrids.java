import com.fs.starfarer.api.impl.campaign.terrain.BrowserHyperspaceAutomatonCompat;
import com.fs.starfarer.api.impl.campaign.terrain.BrowserTiledTerrainCompat;

/** Exercise the CheerpJ-compiled decoders after they have warmed up. */
public final class VerifyBrowserSaveGrids {
    public static void main(String[] args) throws Exception {
        // The stock payloads inflate to 32 bytes of 0xa5 (one bit per tile)
        // and 64 bytes of 0x1b (two bits per cell). Both describe 16x16 grids.
        StringBuilder raw = new StringBuilder("browser-raw-tiles-v1:");
        for (int i = 0; i < 32; i++) raw.append("10100101");
        String transientTiles = raw.toString();
        for (int pass = 0; pass < 400; pass++) {
            int[][] terrain = BrowserTiledTerrainCompat.decodeTilesFast("eJxbuhQ/AABUfxSh", 16, 16);
            int[][] weather = BrowserHyperspaceAutomatonCompat.decodeTilesFast("eJyTlqYMAADboAbB", 16, 16);
            int[][] browser = BrowserTiledTerrainCompat.decodeTilesFast(transientTiles, 16, 16);
            for (int y = 0; y < 16; y++) {
                for (int x = 0; x < 16; x++) {
                    int expected = (0xa5 & (128 >> (x & 7))) != 0 ? 1 : -1;
                    if (terrain[x][y] != expected || browser[x][y] != expected || weather[x][y] != (x & 3)) {
                        throw new AssertionError("Saved grid changed on pass " + pass + " at " + x + "," + y
                                + " terrain=" + terrain[x][y] + " browser=" + browser[x][y]
                                + " weather=" + weather[x][y]);
                    }
                }
            }
        }
        System.out.println("VerifyBrowserSaveGrids: OK");
    }
}
