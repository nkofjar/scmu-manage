import {Navigate,useSearchParams} from 'react-router-dom';
export default function TariffCosts(){const [params]=useSearchParams();return <Navigate to={params.get('tab')==='costs'?'/operating-costs':'/shipping-routes'} replace/>;}
