package in.junction2027.parklink;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ParkingWidgetPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
